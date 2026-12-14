import "@nyte-ai/ui/styles/schema.stylex";
import "./theme/faces.ts";
import "./theme/global.css";

import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { CANVAS_PREVIEW_QUERY } from "../shared/canvas-preview.ts";
import { App } from "./app.tsx";
import { startCanvasPreviewPage } from "./canvas/canvas-preview-page.ts";
import { createClientConnection } from "./feeds/connection.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import { initTheme } from "./theme/init-theme.ts";

const container = document.getElementById("root");

if (new URLSearchParams(location.search).has(CANVAS_PREVIEW_QUERY)) {
  startCanvasPreviewPage();
} else if (container !== null) {
  if (import.meta.env.DEV) void import("react-grab");

  initTheme();
  const connection = createClientConnection();

  window.addEventListener("beforeunload", () => connection.close());

  createRoot(container).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <App connection={connection} savedTabs />
      </MotionConfig>
    </StrictMode>,
  );

  requestAnimationFrame(() => getShellBridge().windowReady());
}
