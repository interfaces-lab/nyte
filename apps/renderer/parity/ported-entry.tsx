import "@nyte-ai/ui/styles/schema.stylex";
import "@nyte-ai/ui/fonts/inter.css";
import "@fontsource-variable/jetbrains-mono";
import "../src/theme/global.css";
import "./parity-freeze.css";

import { applyDisplayMode, applyTint } from "@nyte-ai/ui/appearance";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { applyTransparency } from "../src/theme/appearance.ts";
import { PortedScenarioRoot } from "./ported-scenarios.tsx";
import { parseParityQuery } from "./scenarios.ts";

const { scenario, mode } = parseParityQuery(window.location.search);

document.documentElement.dataset["platform"] = "darwin";
document.documentElement.dataset["nyteSurface"] = "desktop";
applyDisplayMode(mode);
applyTint();
applyTransparency(false);

const container = document.getElementById("root");

if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <PortedScenarioRoot scenario={scenario} />
    </StrictMode>,
  );
}
