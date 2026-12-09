import "@nyte-ai/app/theme/faces.ts";
import "@nyte-ai/app/theme/focus-modality.ts";
import "@nyte-ai/app/theme/global.css";
import { applyCodeAppearance } from "@nyte-ai/app/code/appearance.ts";
import { CodeApp } from "@nyte-ai/app/code/code-app.tsx";
import { openCodeSettings } from "@nyte-ai/app/code/settings/device.ts";
import type { DeviceSource } from "@nyte-ai/app/code/settings/device.ts";
import { open } from "@nyte-ai/sdk/connect";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HOST_PORT_ORIGIN, hostSocket, messagePortEnd } from "../shared/host-port.ts";
import type { PortEnd } from "../shared/host-port.ts";
import { CODE_PORT_CHANNEL } from "./port-channel.ts";

declare global {
  interface Window {
    readonly nyteCode: {
      readonly platform: string;
      readonly openPort: () => void;
      readonly settings: DeviceSource;
    };
  }
}

function openPort(): Promise<PortEnd> {
  const answered = Promise.withResolvers<PortEnd>();

  const receive = (event: MessageEvent): void => {
    if (event.source !== window || event.data?.channel !== CODE_PORT_CHANNEL) return;
    window.removeEventListener("message", receive);
    const [port] = event.ports;

    if (port !== undefined) answered.resolve(messagePortEnd(port));
  };

  window.addEventListener("message", receive);
  window.nyteCode.openPort();

  return answered.promise;
}

const query = new URLSearchParams(location.search);
const folder = query.get("folder") ?? "";
const home = query.get("home") ?? "";

document.title = `Nyte Code — ${folder.split("/").at(-1) ?? ""}`;
document.documentElement.dataset["platform"] = window.nyteCode.platform;

const settings = await openCodeSettings(window.nyteCode.settings);

applyCodeAppearance(settings);

const socket = hostSocket(openPort);
const connection = open(() => socket(`${HOST_PORT_ORIGIN}/api/control`, ""));
createRoot(document.body.appendChild(document.createElement("div"))).render(
  <StrictMode>
    <CodeApp connection={connection} folder={folder} home={home} settings={settings} />
  </StrictMode>,
);
