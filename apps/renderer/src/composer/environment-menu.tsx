import { MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "@nyte-ai/ui/menu";
import type { ReactElement } from "react";
import { CONTEXT_ACTIONS, ContextSelector } from "./context-selector.tsx";
import type { ContextSize } from "./context-selector.tsx";

export interface EnvironmentMenuProps {
  readonly active: boolean;
  readonly size: ContextSize;
  readonly label?: string;
  readonly onOpenServerSettings?: () => void;
}

export function EnvironmentMenu({
  active,
  size,
  label = "This Mac",
  onOpenServerSettings,
}: EnvironmentMenuProps): ReactElement {
  return (
    <ContextSelector
      action={CONTEXT_ACTIONS.selectEnvironment}
      value={label}
      icon="laptop"
      size={size}
      active={active}
    >
      <MenuRadioGroup value="this-mac">
        <MenuRadioItem value="this-mac" icon="laptop">
          {label}
        </MenuRadioItem>
      </MenuRadioGroup>
      {onOpenServerSettings !== undefined && (
        <>
          <MenuSeparator />
          <MenuItem icon="server" onClick={onOpenServerSettings}>
            Server Settings…
          </MenuItem>
        </>
      )}
    </ContextSelector>
  );
}
