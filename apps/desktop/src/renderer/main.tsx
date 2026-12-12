import "@nyte-ai/ui/styles/schema.stylex";
import "./theme/fonts.ts";
import "./theme/global.css";

import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { createClientConnection } from "./feeds/connection.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import { initTheme } from "./theme/init-theme.ts";

if (import.meta.env.DEV) void import("react-grab");

initTheme();
const connection = createClientConnection();

window.addEventListener("beforeunload", () => connection.close());

const container = document.getElementById("root");

if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <App connection={connection} savedTabs />
      </MotionConfig>
    </StrictMode>,
  );

  requestAnimationFrame(() => getShellBridge().windowReady());
}
