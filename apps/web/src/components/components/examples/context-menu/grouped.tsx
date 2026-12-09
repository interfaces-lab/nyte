import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={<div {...props(styles.target)}>Right-click to see grouped actions</div>}
      />
      <ContextMenuContent aria-label="Session">
        <ContextMenuGroup>
          <ContextMenuGroupLabel>Session</ContextMenuGroupLabel>
          <ContextMenuItem icon="copy" onClick={() => {}}>
            Copy Link
          </ContextMenuItem>
          <ContextMenuItem icon="window-app" onClick={() => {}}>
            Open in New Window
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuItem icon="trash" disabled>
            Delete
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
}

const styles = create({
  target: {
    display: "grid",
    placeItems: "center",
    height: 112,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: role.strokeTertiary,
    borderRadius: `calc(${radius.card} - ${space.s1})`,
    backgroundColor: { default: "transparent", "[data-popup-open]": role.fillTertiary },
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    userSelect: "none",
    WebkitTouchCallout: "none",
  },
});
