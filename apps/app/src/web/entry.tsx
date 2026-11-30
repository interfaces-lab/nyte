import { webBridge } from "./install.ts";
import "../theme/faces.ts";
import "../boot/theme.ts";
import "../theme/focus-modality.ts";
import "../theme/global.css";
import { createBrowserHistory } from "@tanstack/react-router";
import { focusManager } from "@tanstack/react-query";
import { Button } from "@nyte-ai/ui/button";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../app.tsx";
import { loadLocalResources } from "../data/local-host.ts";
import { createAppRouter } from "../shell/routes.tsx";
import { connectionProblem } from "../contract/connection.ts";
import { connection as installedConnection, hostChanged } from "../data/connection.ts";
import { forgetFirstFrame, recordFirstFrame, seedFirstFrame } from "../boot/first-frame.ts";
import { startRendererStartup } from "../boot/startup.ts";
import { StartupFailure } from "../boot/startup-failure.tsx";
import { AddFolderDialogHost } from "./add-folder.tsx";
import { ConnectScreen } from "./connect-screen.tsx";
import { DesktopFrame } from "./desktop-frame.tsx";
import {
  displayAddress,
  forgetAddress,
  loadAddress,
  readPairingRequest,
  saveAddress,
} from "./connection.ts";

const container = document.getElementById("root");

if (container === null) throw new Error("Missing #root");

const pairing = readPairingRequest(new URL(location.href));

const router = createAppRouter({ history: createBrowserHistory() });

const root = createRoot(container);

function mountApp(
  address: string,
  mount: (shell: ReactNode) => void,
  open: () => Promise<void>,
): void {
  focusManager.setEventListener((setFocused) => {
    const update = (): void => {
      setFocused(document.visibilityState !== "hidden" && document.hasFocus());
    };

    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    update();

    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  });

  performance.mark("nyte:startup");

  startRendererStartup({
    fonts: ['13px "Inter Variable"', '12px "JetBrains Mono Variable"'],
    router,
    mountShell: () =>
      mount(
        <StrictMode>
          <App appIcon={{ light: "/icon.svg", dark: "/icon.svg" }} router={router} />
          <AddFolderDialogHost />
        </StrictMode>,
      ),
    connect: () =>
      open()
        .then(loadLocalResources)
        .then(() => {
          recordFirstFrame(address, installedConnection().hostId);
        }),
    showError: (retry) => {
      mount(
        <StartupFailure
          message={`Couldn’t open the workspace on ${displayAddress(address)}.`}
          onRetry={retry}
        />,
      );
    },
  });
}

function mountManual(address: string): (shell: ReactNode) => void {
  return (shell) =>
    root.render(
      <DesktopFrame
        name={displayAddress(address)}
        actions={
          <Button
            size="xs"
            onClick={() => {
              forgetAddress();
              location.replace("/");
            }}
          >
            Disconnect
          </Button>
        }
      >
        {shell}
      </DesktopFrame>,
    );
}

function start(address: string): void {
  seedFirstFrame(address, undefined);
  mountApp(address, mountManual(address), async () => undefined);
}

function showConnectScreen(initial?: string, failure?: string): void {
  root.render(<ConnectScreen initial={initial} failure={failure} onConnected={start} />);
}

function refuse(address: string, cause: unknown): void {
  if (hostChanged(cause)) forgetFirstFrame();
  showConnectScreen(address, connectionProblem(cause).message);
}

async function resume(address: string, fromLink: boolean): Promise<void> {
  if (!fromLink && seedFirstFrame(address, undefined)) {
    mountApp(address, mountManual(address), () =>
      webBridge.connect(address).then(
        () => saveAddress(address),
        (cause: unknown) => {
          if (connectionProblem(cause).kind === "denied" || hostChanged(cause)) {
            refuse(address, cause);
          }

          throw cause;
        },
      ),
    );

    return;
  }

  const connected = await webBridge.connect(address).then(
    () => true,
    (cause: unknown) => {
      refuse(address, cause);

      return false;
    },
  );

  if (!connected) return;
  saveAddress(address);
  start(address);
}

const known = pairing?.kind === "valid" ? pairing.address : loadAddress();

if (pairing?.kind === "invalid") {
  showConnectScreen(pairing.text, "This pairing link names no host address.");
} else if (known === undefined) showConnectScreen();
else void resume(known, pairing !== undefined);
