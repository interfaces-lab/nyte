import "@nyte-ai/ui/styles/schema.stylex";
import "../theme/faces.ts";
import "../theme/global.css";

import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { pageRevealGate, WindowReveal } from "../lib/window-reveal.tsx";
import { initTheme } from "../theme/init-theme.ts";
import { readOpenSection } from "./sections.ts";
import { SettingsApp, settingsPage } from "./settings-app.tsx";

const container = document.getElementById("root");

if (container !== null) {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const connection = open(webSocketDial(`${protocol}//${location.host}/api/control`));
  const asked = readOpenSection(new URLSearchParams(location.search).get("page"));

  if (asked !== undefined) settingsPage.set(asked);
  initTheme();
  window.addEventListener("beforeunload", () => connection.close());

  const reveal = pageRevealGate();

  createRoot(container).render(
    <StrictMode>
      <WindowReveal gate={reveal}>
        <MotionConfig reducedMotion="user">
          <SettingsApp connection={connection} />
        </MotionConfig>
      </WindowReveal>
    </StrictMode>,
  );
}
