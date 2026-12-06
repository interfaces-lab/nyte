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

export const ContextMenu = ContextMenuPrimitive.Root;

export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;

export function ContextMenuContent(props: MenuContentProps): ReactElement {
  return <MenuLayer data-slot="context-menu-content" {...props} />;
}
