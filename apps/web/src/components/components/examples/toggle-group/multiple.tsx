import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";

export function Component() {
  return (
    <ToggleGroup multiple defaultValue={["sidebar"]} aria-label="Panels">
      <Toggle value="sidebar" size="sm" iconOnly icon="panel-left" aria-label="Sidebar" />
      <Toggle value="terminal" size="sm" iconOnly icon="console" aria-label="Terminal" />
      <Toggle value="inspector" size="sm" iconOnly icon="panel-right" aria-label="Inspector" />
    </ToggleGroup>
  );
}
