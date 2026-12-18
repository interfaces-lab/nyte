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

/** A menu of actions for the thing under the pointer, opened by right click or long press. */
export const ContextMenu = ContextMenuPrimitive.Root;

/** The area that opens the menu on right click or long press. */
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;

/** The menu, opened at the pointer. It flips to stay beside the pointer near the window edge. */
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
