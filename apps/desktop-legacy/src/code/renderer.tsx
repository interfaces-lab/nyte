import "@nyte-ai/ui/styles/schema.stylex";
import "@nyte-ai/app/theme/faces.ts";
import "@nyte-ai/app/theme/focus-modality.ts";
import "@nyte-ai/app/theme/global.css";
import { App } from "@nyte-ai/app/code/app.tsx";
import type { HostBridge } from "@nyte-ai/app/code/app.tsx";
import { applyAppearance } from "@nyte-ai/app/code/appearance.ts";
import { openDeviceSettings } from "@nyte-ai/app/code/settings/device.ts";
import type { DeviceSource } from "@nyte-ai/app/code/settings/device.ts";
import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import { StrictMode, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { HOST_PORT_ORIGIN, hostSocket, messagePortEnd } from "../shared/host-port.ts";
import type { PortEnd } from "../shared/host-port.ts";
import type {
  AcceptTabEvent,
  CommitDropPayload,
  CommitDropResult,
  DragHoverEvent,
  DragMovePayload,
  TabPayload,
} from "./commands-channel.ts";
import { PORT_CHANNEL } from "./port-channel.ts";

declare global {
  interface Window {
    readonly nyteCode: {
      readonly platform: string;
      readonly openPort: () => void;
      readonly openFolder: () => Promise<string | null>;
      readonly setTitle: (title: string) => void;
      readonly onCommand: (listener: (command: string) => void) => () => void;
      readonly onServerReady: (listener: () => void) => () => void;
      readonly windows: {
        readonly dragMove: (payload: DragMovePayload) => void;
        readonly dragCancel: (dragId: string) => void;
        readonly commitDrop: (payload: CommitDropPayload) => Promise<CommitDropResult>;
        readonly closeWindow: () => void;
        readonly newWindow: () => void;
        readonly setFolder: (folder: string) => void;
        readonly onDragHover: (listener: (event: DragHoverEvent | null) => void) => () => void;
        readonly onAcceptTab: (listener: (event: AcceptTabEvent) => void) => () => void;
      };
      readonly settings: DeviceSource;
    };
  }
}

function openPort(): Promise<PortEnd> {
  const answered = Promise.withResolvers<PortEnd>();

  const receive = (event: MessageEvent<unknown>): void => {
    if (
      event.source !== window ||
      typeof event.data !== "object" ||
      event.data === null ||
      !("channel" in event.data) ||
      event.data.channel !== PORT_CHANNEL
    ) {
      return;
    }
    window.removeEventListener("message", receive);
    const [port] = event.ports;

    if (port === undefined) {
      answered.reject(new TypeError("The Nyte Code host port was not transferred."));

      return;
    }
    answered.resolve(messagePortEnd(port));
  };

  window.addEventListener("message", receive);
  window.nyteCode.openPort();

  return answered.promise;
}

function parseInitialTab(raw: string | null): TabPayload | undefined {
  if (raw === null || raw.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("kind" in parsed) ||
      !("path" in parsed) ||
      typeof parsed.path !== "string" ||
      parsed.path.length === 0
    ) {
      return undefined;
    }
    if (parsed.kind === "file") {
      const line = "line" in parsed && typeof parsed.line === "number" ? parsed.line : undefined;

      return { kind: "file", path: parsed.path, ...(line === undefined ? {} : { line }) };
    }
    if (
      parsed.kind === "diff" &&
      "style" in parsed &&
      (parsed.style === "unified" || parsed.style === "split")
    ) {
      return { kind: "diff", path: parsed.path, style: parsed.style };
    }
  } catch {
    return undefined;
  }

  return undefined;
}

function Root({
  connection,
  initialFolder,
  initialTab,
  initialSidebarOpen,
  home,
  settings,
}: {
  readonly connection: Connection;
  readonly initialFolder: string;
  readonly initialTab: TabPayload | undefined;
  readonly initialSidebarOpen: boolean | undefined;
  readonly home: string;
  readonly settings: Awaited<ReturnType<typeof openDeviceSettings>>;
}): ReactElement {
  const [folder, setFolder] = useState(initialFolder);

  const host: HostBridge = {
    openFolder: async () => {
      const picked = await window.nyteCode.openFolder();

      if (picked === null) return;
      const title = `Nyte Code — ${picked.split("/").at(-1) ?? picked}`;

      document.title = title;
      window.nyteCode.setTitle(title);
      window.nyteCode.windows.setFolder(picked);
      setFolder(picked);
    },
    onCommand: window.nyteCode.onCommand,
    windows: window.nyteCode.windows,
  };

  return (
    <App
      key={folder}
      connection={connection}
      folder={folder}
      home={home}
      settings={settings}
      host={host}
      initialTab={folder === initialFolder ? initialTab : undefined}
      initialSidebarOpen={folder === initialFolder ? initialSidebarOpen : undefined}
    />
  );
}

const query = new URLSearchParams(location.search);
const initialFolder = query.get("folder") ?? "";
const home = query.get("home") ?? "";
const initialTab = parseInitialTab(query.get("tab"));
const sidebarParam = query.get("sidebar");
const initialSidebarOpen = sidebarParam === null ? undefined : sidebarParam !== "0";

document.title = `Nyte Code — ${initialFolder.split("/").at(-1) ?? ""}`;
document.documentElement.dataset["platform"] = window.nyteCode.platform;

const settings = await openDeviceSettings(window.nyteCode.settings);

applyAppearance(settings);

const socket = hostSocket(openPort);
const connection = open(() => socket(`${HOST_PORT_ORIGIN}/api/control`, ""));
const stopServerReady = window.nyteCode.onServerReady(() => connection.wake());

window.addEventListener(
  "beforeunload",
  () => {
    stopServerReady();
    connection.close();
  },
  { once: true },
);

createRoot(document.body.appendChild(document.createElement("div"))).render(
  <StrictMode>
    <Root
      connection={connection}
      initialFolder={initialFolder}
      initialTab={initialTab}
      initialSidebarOpen={initialSidebarOpen}
      home={home}
      settings={settings}
    />
  </StrictMode>,
);
