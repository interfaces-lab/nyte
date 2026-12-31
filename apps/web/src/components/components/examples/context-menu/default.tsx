import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={<div {...props(text.sm, styles.target)}>Right-click to see actions</div>}
      />
      <ContextMenuContent aria-label="Session">
        <ContextMenuItem icon="pencil" onClick={() => {}}>
          Rename
        </ContextMenuItem>
        <ContextMenuItem icon="copy" onClick={() => {}}>
          Duplicate
        </ContextMenuItem>
        <ContextMenuItem icon="archive" onClick={() => {}}>
          Archive
        </ContextMenuItem>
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
    userSelect: "none",
    WebkitTouchCallout: "none",
  },
});
