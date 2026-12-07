import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";

export function Component() {
  return (
    <ToggleGroup defaultValue={["medium"]} aria-label="Effort">
      <Toggle value="low" size="sm">
        Low
      </Toggle>
      <Toggle value="medium" size="sm">
        Medium
      </Toggle>
      <Toggle value="high" size="sm">
        High
      </Toggle>
    </ToggleGroup>
  );
}
