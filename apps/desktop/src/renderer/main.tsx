import "@nyte-ai/ui/styles/schema.stylex";
import "./theme/faces.ts";
import "./theme/global.css";

import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { keepUnsavedText } from "./editing/kept-text.ts";
import { reportUnsavedFiles } from "./editor/report-unsaved.ts";
import { createClientConnection } from "./shell/client-connection.ts";
import { followPreferences } from "./lib/preferences.ts";
import { claimMainDesk } from "./shell/window-layout.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import { pageRevealGate, WindowReveal } from "./lib/window-reveal.tsx";
import { initTheme } from "./theme/init-theme.ts";
import { FirstRun } from "./onboarding/first-run.tsx";

const container = document.getElementById("root");

if (container !== null) {
  if (import.meta.env.DEV) void import("react-grab");

  followPreferences();
  initTheme();
  const connection = createClientConnection();

  // WARNING: before the listener that closes the connection, which tells whether the server has the text.
  getShellBridge().onKeptTextAsk(keepUnsavedText(connection, { app: getShellBridge() }));
  window.addEventListener("pagehide", () => connection.close());
  reportUnsavedFiles();

  const reveal = pageRevealGate();
  const sharedDesk = await claimMainDesk(navigator.locks, window.sessionStorage);

  createRoot(container).render(
    <StrictMode>
      <WindowReveal gate={reveal}>
        <MotionConfig reducedMotion="user">
          <FirstRun connection={connection}>
            {(paused) => <App connection={connection} sharedDesk={sharedDesk} paused={paused} />}
          </FirstRun>
        </MotionConfig>
      </WindowReveal>
    </StrictMode>,
  );
}
