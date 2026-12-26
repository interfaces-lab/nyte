import "@nyte-ai/ui/styles/schema.stylex";
import "../theme/faces.ts";
import "../theme/global.css";

import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import { createRoot } from "react-dom/client";
import { followPreferences } from "../lib/preferences.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { initTheme } from "../theme/init-theme.ts";
import { readOpenSection } from "./sections.ts";
import { settingsPage } from "./settings-app.tsx";
import { runSettings } from "./settings-window.tsx";

const container = document.getElementById("root");

if (container !== null) {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const connection = open(webSocketDial(`${protocol}//${location.host}/api/control`));
  const asked = readOpenSection(new URLSearchParams(location.search).get("page"));

  if (asked !== undefined) settingsPage.set(asked);
  followPreferences();
  initTheme();
  window.addEventListener("beforeunload", () => connection.close());

  runSettings(createRoot(container), connection, getShellBridge());
}
