// The setting, built from the Settings window's own section, rows and toggle group.
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import type { PanelSide } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";
import {
  OptionSelect,
  SettingsRow,
  SettingsSection,
} from "../../../apps/desktop/src/renderer/settings/rows.tsx";
import type { Placement } from "./frame.tsx";

const EDGES: readonly {
  readonly value: Placement;
  readonly label: string;
  readonly side: PanelSide;
}[] = [
  { value: "above", label: "Above", side: "bottom" },
  { value: "left", label: "Left", side: "left" },
  { value: "right", label: "Right", side: "right" },
  { value: "below", label: "Below", side: "bottom" },
];

export function ToolbarSettings({ placement }: { readonly placement: Placement }): ReactElement {
  return (
    <TooltipProvider>
      <SettingsSection title="Sidebar">
        <SettingsRow title="Position" controlWidth="wide">
          <ToggleGroup aria-label="Position" value={[placement]} onValueChange={() => undefined}>
            {EDGES.map((edge) => (
              <Toggle key={edge.value} value={edge.value} size="sm">
                <span
                  style={{
                    display: "inline-flex",
                    transform: edge.value === "above" ? "scaleY(-1)" : undefined,
                  }}
                >
                  <PanelToggleIcon side={edge.side} visible size="sm" />
                </span>
                {edge.label}
              </Toggle>
            ))}
          </ToggleGroup>
        </SettingsRow>
        <SettingsRow title="When Hidden">
          <OptionSelect
            label="When Hidden"
            options={[
              { value: "peek", label: "Show at the edge" },
              { value: "off", label: "Stay hidden" },
            ]}
            value="peek"
            onValueChange={() => undefined}
          />
        </SettingsRow>
      </SettingsSection>
    </TooltipProvider>
  );
}
