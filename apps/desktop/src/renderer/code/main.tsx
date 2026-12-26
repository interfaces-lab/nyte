import "@nyte-ai/ui/styles/schema.stylex";
import "../theme/faces.ts";
import "../theme/global.css";

import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { StrictMode, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { CodeBridge, CodeTab } from "../../shared/code-contract.ts";
import { keepUnsavedText } from "../editing/kept-text.ts";
import { shownHost } from "../lib/hosts-bridge.ts";
import { HostDialogs } from "../hosts/dialogs.tsx";
import { pickFolder } from "../hosts/folder-dialog.tsx";
import { followPreferences } from "../lib/preferences.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { pageRevealGate, WindowReveal } from "../lib/window-reveal.tsx";
import { MenuAbout } from "../chrome/menu-about.tsx";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { App } from "./app.tsx";
import type { HostBridge } from "./app.tsx";
import { applyAppearance } from "./appearance.ts";
import { baseName } from "./format.ts";
import { deviceSettings as settings } from "./settings/device.ts";
import type { DeviceSettings } from "./settings/device.ts";
import type { DocumentTab } from "./split-layout.ts";
import { reportUnsavedText } from "./unsaved-text.ts";
import { keepCodeWindowPlace } from "./window-address.ts";

function windowTitle(folder: string): string {
  return `Nyte Code — ${baseName(folder)}`;
}

function Root({
  connection,
  bridge,
  first,
  settings,
}: {
  readonly connection: Connection;
  readonly bridge: CodeBridge | undefined;
  readonly first: {
    readonly folder: string;
    readonly tab: CodeTab | undefined;
    readonly sidebarOpen: boolean | undefined;
  };
  readonly settings: DeviceSettings;
}): ReactElement {
  const [folder, setFolder] = useState(first.folder);

  const keepPlace = (shown: string, tab: DocumentTab | undefined): void =>
    keepCodeWindowPlace({ folder: shown, tab }, location, history);

  const host: HostBridge | undefined =
    bridge === undefined
      ? undefined
      : {
          openFolder: async () => {
            const there = shownHost() === null ? undefined : await pickFolder(connection, folder);

            if (there === null) return;
            const picked = await bridge.openFolder(there);

            if (picked === null || picked === folder) return;
            document.title = windowTitle(picked);
            keepPlace(picked, undefined);
            setFolder(picked);
          },
          onCommand: bridge.onCommand,
          onOpenFile: bridge.onOpenFile,
          openNyte: bridge.openNyte,
          windows: bridge.windows,
        };

  return (
    <TooltipProvider>
      <App
        key={folder}
        connection={connection}
        folder={folder}
        settings={settings}
        onTabShown={(tab) => keepPlace(folder, tab)}
        {...(host === undefined ? {} : { host })}
        {...(folder === first.folder && first.tab !== undefined ? { initialTab: first.tab } : {})}
        {...(folder === first.folder && first.sidebarOpen !== undefined
          ? { initialSidebarOpen: first.sidebarOpen }
          : {})}
      />
      <MenuAbout />
      <HostDialogs />
    </TooltipProvider>
  );
}

const container = document.getElementById("root");
const query = new URLSearchParams(location.search);
const folder = query.get("folder") ?? "";
const sidebar = query.get("sidebar");
const tab = query.get("tab");

if (container !== null) {
  if (import.meta.env.DEV) void import("react-grab");

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const connection = open(webSocketDial(`${protocol}//${location.host}/api/control`));

  document.title = windowTitle(folder);
  followPreferences();
  applyAppearance(settings);
  ensureHighlighterPreloaded();
  // WARNING: before the listener that closes the connection, which tells whether the server has the text.
  getShellBridge().onKeptTextAsk(keepUnsavedText(connection, { app: getShellBridge() }));
  // WARNING: not beforeunload. A window's listeners run in the order they were added, capture or not, and what this window runs is ended over the connection there.
  window.addEventListener("pagehide", () => connection.close());
  reportUnsavedText(connection, (unsaved) => getShellBridge().setUnsaved(unsaved));

  const reveal = pageRevealGate();

  createRoot(container).render(
    <StrictMode>
      <WindowReveal gate={reveal}>
        <Root
          connection={connection}
          bridge={window.nyteCode}
          first={{
            folder,
            tab: tab === null ? undefined : JSON.parse(tab),
            sidebarOpen: sidebar === null ? undefined : sidebar !== "0",
          }}
          settings={settings}
        />
      </WindowReveal>
    </StrictMode>,
  );
}
