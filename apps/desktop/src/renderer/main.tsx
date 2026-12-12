import "@nyte-ai/ui/styles/schema.stylex";
import "./theme/faces.ts";
import "./theme/global.css";

import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { createClientConnection } from "./feeds/connection.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import { initTheme } from "./theme/init-theme.ts";

if (import.meta.env.DEV) void import("react-grab");

const stopTheme = initTheme();
const connection = createClientConnection();

window.addEventListener("beforeunload", () => {
  connection.close();
  stopTheme();
});

const container = document.getElementById("root");

if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <App connection={connection} />
      </MotionConfig>
    </StrictMode>,
  );

  requestAnimationFrame(() => {
    const bridge = getShellBridge();
    if (typeof bridge.windowReady === "function") bridge.windowReady();
  });
}
