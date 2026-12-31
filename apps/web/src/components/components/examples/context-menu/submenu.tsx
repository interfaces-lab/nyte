import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

const PROJECTS = ["Nyte", "Design", "Website"];

export function Component() {
  const [project, setProject] = useState("Nyte");

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div {...props(text.sm, styles.target)}>Right-click to see submenus and shortcuts</div>
        }
      />
      <ContextMenuContent aria-label="Session">
        <ContextMenuGroup>
          <ContextMenuSub>
            <ContextMenuSubTrigger icon="folder" value={project}>
              Move to
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuRadioGroup value={project} onValueChange={setProject}>
                {PROJECTS.map((name) => (
                  <ContextMenuRadioItem key={name} value={name} closeOnClick>
                    {name}
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem icon="pin" meta="⌘P" onClick={() => {}}>
            Pin
          </ContextMenuItem>
          <ContextMenuItem icon="pencil" meta="⌘R" onClick={() => {}}>
            Rename
          </ContextMenuItem>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuItem icon="trash" variant="danger" meta="⌘⌫" onClick={() => {}}>
          Delete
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
