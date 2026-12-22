import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import type { ReactElement } from "react";

import { MenuLayer } from "./menu.tsx";
import type { MenuContentProps } from "./menu.tsx";

export {
  MenuGroup as ContextMenuGroup,
  MenuRadioGroup as ContextMenuRadioGroup,
  MenuSub as ContextMenuSub,
  MenuSubContent as ContextMenuSubContent,
  MenuItem as ContextMenuItem,
  MenuLinkItem as ContextMenuLinkItem,
  MenuRadioItem as ContextMenuRadioItem,
  MenuCheckboxItem as ContextMenuCheckboxItem,
  MenuSubTrigger as ContextMenuSubTrigger,
  MenuSeparator as ContextMenuSeparator,
  MenuGroupLabel as ContextMenuGroupLabel,
} from "./menu.tsx";

const POINTER_COLLISION: NonNullable<MenuContentProps["collisionAvoidance"]> = {
  side: "flip",
  align: "flip",
  fallbackAxisSide: "none",
};

export const ContextMenu = ContextMenuPrimitive.Root;

export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;

export function ContextMenuContent({
  sideOffset = 0,
  alignOffset = 0,
  collisionAvoidance = POINTER_COLLISION,
  ...rest
}: MenuContentProps): ReactElement {
  return (
    <MenuLayer
      data-slot="context-menu-content"
      motion="scale"
      sideOffset={sideOffset}
      alignOffset={alignOffset}
      collisionAvoidance={collisionAvoidance}
      {...rest}
    />
  );
}
