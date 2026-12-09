import type { CodeSettings } from "./device.ts";
import { choice } from "./model.ts";
import type { SettingsCatalog } from "./model.ts";
import {
  ConnectionView,
  LanguageServersView,
  LocalApiView,
  TailscaleView,
  VersionView,
} from "./server-views.tsx";

/** Every setting a Code window has: this Mac's, from the device file, and the server's, drawn from its API. */
export function codeCatalog(settings: CodeSettings): SettingsCatalog {
  return [
    {
      id: "server",
      title: "Server",
      icon: "server",
      sections: [
        {
          id: "nyte-server",
          title: "Nyte Server",
          description: "The server this window edits files through.",
          keywords: ["server", "status", "version", "connection"],
          entries: [
            {
              id: "server-status",
              title: "Server status",
              description: "Whether this window is connected to the server.",
              keywords: ["connected", "away", "reconnect", "running"],
              control: { kind: "view", View: ConnectionView },
            },
            {
              id: "server-version",
              title: "Version",
              description: "The server's version and build.",
              keywords: ["release", "build", "update"],
              control: { kind: "view", View: VersionView },
            },
          ],
        },
        {
          id: "tailscale",
          title: "Tailscale",
          description: "Reach this server from your other devices over your tailnet.",
          keywords: ["network", "remote", "tailnet", "vpn"],
          entries: [
            {
              id: "serve-over-tailscale",
              title: "Serve over Tailscale",
              description: "Let your devices on your tailnet connect to this server.",
              keywords: ["enable", "disable", "share", "hostname", "address"],
              control: { kind: "view", View: TailscaleView },
            },
          ],
        },
      ],
    },
    {
      id: "interface",
      title: "Interface",
      icon: "customize",
      sections: [
        {
          id: "appearance",
          title: "Appearance",
          description: "How this Mac shows Nyte Code.",
          keywords: ["look", "colors"],
          entries: [
            {
              id: "theme",
              title: "Theme",
              description: "Follow the system, or stay light or dark.",
              keywords: ["dark mode", "light mode", "system", "color scheme"],
              control: choice(settings.theme, [
                { value: "system", label: "System" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]),
            },
          ],
        },
      ],
    },
    {
      id: "editor",
      title: "Editor",
      icon: "code-brackets",
      sections: [
        {
          id: "typography",
          title: "Typography",
          description: "The font code is set in.",
          keywords: ["text", "typeface", "font"],
          entries: [
            {
              id: "code-font",
              title: "Code font",
              description: "Code in the editor. Lists the monospaced fonts on this Mac.",
              keywords: ["font", "family", "typeface", "monospace", "mono"],
              control: { kind: "font", setting: settings.codeFont },
            },
            {
              id: "code-font-size",
              title: "Font size",
              description: "Code text size, in pixels.",
              keywords: ["text size", "larger", "smaller", "zoom", "px"],
              control: { kind: "number", setting: settings.codeFontSize, min: 11, max: 15 },
            },
          ],
        },
        {
          id: "display",
          title: "Display",
          description: "What the editor shows around the code.",
          keywords: ["view", "gutter"],
          entries: [
            {
              id: "line-numbers",
              title: "Line numbers",
              description: "Number each line in the gutter.",
              keywords: ["gutter", "numbers"],
              control: { kind: "switch", setting: settings.fileLineNumbers },
            },
            {
              id: "word-wrap",
              title: "Word wrap",
              description: "Wrap long lines at the edge of the editor.",
              keywords: ["wrap", "long lines", "soft wrap", "overflow"],
              control: { kind: "switch", setting: settings.fileWordWrap },
            },
          ],
        },
        {
          id: "language-servers",
          title: "Language Servers",
          description: "The servers that check code and answer go to definition.",
          keywords: ["lsp", "gopls", "typescript", "diagnostics", "intellisense"],
          entries: [
            {
              id: "language-servers-status",
              title: "Language servers",
              description: "The servers for the open file and how they are doing.",
              keywords: ["status", "ready", "installed", "missing"],
              control: { kind: "view", View: LanguageServersView },
            },
          ],
        },
      ],
    },
    {
      id: "developer",
      title: "Developer",
      icon: "console",
      sections: [
        {
          id: "developer",
          title: "Developer",
          description: "Settings for working on Nyte itself.",
          keywords: ["advanced", "debug"],
          entries: [
            {
              id: "developer-mode",
              title: "Developer Mode",
              description: "Show the local API and other settings for development.",
              keywords: ["enable", "advanced", "development", "debugging"],
              control: { kind: "switch", setting: settings.developerMode },
            },
          ],
        },
        {
          id: "local-api",
          title: "Local API",
          description: "The socket this window reaches the server on.",
          keywords: ["socket", "control api", "schema", "endpoint"],
          needs: "developer",
          entries: [
            {
              id: "local-api-socket",
              title: "Local API",
              description:
                "Where the server listens on this Mac, and whether it speaks this app's API.",
              keywords: ["unix socket", "socket path", "schema", "version"],
              needs: "developer",
              control: { kind: "view", View: LocalApiView },
            },
          ],
        },
      ],
    },
  ];
}
