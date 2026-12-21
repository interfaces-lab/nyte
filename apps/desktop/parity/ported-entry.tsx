import "@nyte-ai/ui/styles/schema.stylex";
import "@nyte-ai/ui/fonts/inter.css";
import "@fontsource-variable/jetbrains-mono";
import "../src/renderer/theme/global.css";
import "./parity-freeze.css";

import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { getShellBridge } from "../src/renderer/lib/shell-bridge.ts";
import { applyTransparency } from "../src/renderer/theme/appearance.ts";
import { PortedScenarioRoot } from "./ported-scenarios.tsx";
import { parseParityQuery } from "./scenarios.ts";

const { scenario, mode, material } = parseParityQuery(window.location.search);

window.nyteShell = { ...getShellBridge(), platform: "darwin" };

document.documentElement.dataset["platform"] = "darwin";
document.documentElement.dataset["nyteSurface"] = "desktop";
document.documentElement.dataset["parityMaterial"] = material;
applyDisplayMode(mode);
applyTransparency(material === "classic" ? 1 : 0);

const container = document.getElementById("root");

if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <MotionConfig reducedMotion="always">
        <PortedScenarioRoot scenario={scenario} />
      </MotionConfig>
    </StrictMode>,
  );
}
