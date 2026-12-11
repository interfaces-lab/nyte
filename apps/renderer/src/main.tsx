import "@nyte-ai/ui/styles/schema.stylex";
import "./theme/faces.ts";
import "./theme/global.css";

import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app.tsx";
import { createClientConnection } from "./feeds/connection.ts";
import { installPerfBridge, markPerf } from "./lib/perf.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import { initTheme } from "./styles/theme.ts";

installPerfBridge();
markPerf("nyte:boot");

const stopTheme = initTheme();
const registry = createClientConnection();

window.addEventListener("beforeunload", () => {
  registry.close();
  stopTheme();
});

const container = document.getElementById("root");

if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <App registry={registry} />
      </MotionConfig>
    </StrictMode>,
  );

  requestAnimationFrame(() => {
    const bridge = getShellBridge();
    if (typeof bridge.windowReady === "function") bridge.windowReady();
  });
}
