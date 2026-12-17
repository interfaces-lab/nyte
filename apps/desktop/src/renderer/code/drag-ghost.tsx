import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { layer, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { appearance, role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { Tab } from "./split-layout.ts";
import type { DragPointer } from "./tab-drag.ts";

/** The tab that follows the pointer while it is dragged between panes. */
export function DragGhost({
  tab,
  label,
  pointer,
}: {
  readonly tab: Tab;
  readonly label: string;
  readonly pointer: DragPointer;
}): ReactElement {
  const at = useSyncExternalStore(pointer.subscribe, pointer.get);

  return (
    <div
      aria-hidden="true"
      {...props(styles.dragGhost, styles.dragGhostAt(at.x, at.y), hairline.ringAfter)}
    >
      {tab.kind === "terminal" ? (
        <Icon name="console" size="sm" />
      ) : (
        <FileTypeIcon path={tab.path} />
      )}
      <span {...props(styles.dragGhostLabel, truncate)}>{label}</span>
    </div>
  );
}

const styles = create({
  dragGhost: {
    "--nyte-hairline-elevation": shadow.shadowMdOutline,
    position: "fixed",
    insetBlockStart: 0,
    // oxlint-disable-next-line nyte-design/logical-properties -- PointerEvent.clientX is always measured from the physical left viewport edge
    left: 0,
    zIndex: layer.dragPreview,
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    maxWidth: 220,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.popupMaterial,
    backdropFilter: appearance.popupMaterialFilter,
    color: role.contentPrimary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    pointerEvents: "none",
    userSelect: "none",
  },
  dragGhostAt: (x: number, y: number) => ({
    transform: `translate3d(${String(Math.round(x + 12))}px, ${String(Math.round(y + 12))}px, 0)`,
  }),
  dragGhostLabel: {
    minWidth: 0,
  },
});
