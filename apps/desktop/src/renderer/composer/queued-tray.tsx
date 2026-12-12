import type { IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { TraySurface } from "../shared/tray-surface.tsx";
import { tray } from "../theme/schema.stylex.ts";

const ROW_TEXT_INSET = `calc((${tray.rowHeight} - ${type.leadingBase}) / 2)`;

const styles = create({
  header: {
    display: "flex",
    alignItems: "center",
    paddingBlockStart: space.s2_5,
    paddingInline: tray.paddingInline,
    flexShrink: 0,
  },
  title: { minWidth: 0 },
  hint: {
    flexShrink: 0,
    whiteSpace: "pre",
  },
  scroll: {
    flexShrink: 1,
    minWidth: 0,
    minHeight: 0,
    maxHeight: 260,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  list: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: space.px,
    minWidth: 0,
    paddingBlockStart: `calc(${space.s5} - ${ROW_TEXT_INSET})`,
    paddingBlockEnd: `calc(${space.s2_5} - ${ROW_TEXT_INSET})`,
    paddingInline: tray.rowInset,
  },
  row: {
    minHeight: tray.rowHeight,
    "--_row-padding-inline": `calc(${tray.paddingInline} - ${tray.rowInset})`,
  },
  rowActions: {
    marginInlineEnd: `calc(${space.s0_5} + ${tray.rowInset} - ${tray.paddingInline})`,
  },
  primary: {
    color: role.contentSecondary,
    cursor: "default",
  },
  body: {
    marginBlock: space.s1,
  },
  preview: {
    display: "-webkit-box",
    overflow: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
  },
});

function queuedItemPreview(item: StoreItem): string {
  const words = item.text.trim();
  if (words !== "") return words;

  const files = item.files ?? [];
  const imageCount = files.filter((file) => file.mime.startsWith("image/")).length;
  if (imageCount > 0) {
    return imageCount === 1 ? "1 image" : `${String(imageCount)} images`;
  }
  return files.length === 1 ? "1 file" : `${String(files.length)} files`;
}

export interface QueuedTrayProps {
  readonly items: readonly StoreItem[];
  readonly editingId?: IdEntry;
  readonly editBlock?: "asking" | "editing" | null;
  readonly onEdit?: (item: StoreItem) => void;
  readonly enterSteers: boolean;
  readonly onSteer: (item: StoreItem) => void;
  readonly onRemove: (id: IdEntry) => void;
}

export function QueuedTray({
  items,
  editingId,
  editBlock = null,
  onEdit,
  enterSteers,
  onSteer,
  onRemove,
}: QueuedTrayProps): ReactElement | null {
  if (items.length === 0) return null;

  const count = items.length;
  const editBlocked =
    editBlock === "editing" ? "Finish editing the queued message first." : undefined;

  return (
    <TraySurface label="Queued messages">
      <div {...props(styles.header)}>
        <span {...props(truncate, styles.title)}>
          {String(count)} queued {count === 1 ? "message" : "messages"}
        </span>
        {enterSteers && <span {...props(text.sm, styles.hint)}> · Enter to steer</span>}
      </div>
      <div data-nyte-scrollport {...props(styles.scroll)}>
        <div role="list" aria-label="Queued messages" {...props(styles.list)}>
          {items.map((item) => {
            const preview = queuedItemPreview(item);
            return (
              <Row
                key={item.id}
                role="listitem"
                data-queue-row={item.id}
                revealActions
                interactive
                selected={editingId === item.id}
                xstyle={styles.row}
              >
                <Row.Primary render={<div />} xstyle={styles.primary}>
                  <Row.Body xstyle={styles.body}>
                    <span title={preview} {...props(styles.preview)}>
                      {preview}
                    </span>
                  </Row.Body>
                </Row.Primary>
                {editingId !== item.id && (
                  <Row.Actions xstyle={styles.rowActions}>
                    {onEdit !== undefined && (
                      <Button
                        iconOnly
                        icon="pencil"
                        aria-label="Edit queued message"
                        disabled={editBlock !== null}
                        disabledReason={editBlocked}
                        onClick={() => onEdit(item)}
                      />
                    )}
                    <Button
                      iconOnly
                      icon="arrow-up"
                      aria-label="Steer"
                      title="Sends without stopping the agent"
                      onClick={() => onSteer(item)}
                    />
                    <Button
                      iconOnly
                      icon="trash"
                      aria-label="Remove queued message"
                      onClick={() => onRemove(item.id)}
                    />
                  </Row.Actions>
                )}
              </Row>
            );
          })}
        </div>
      </div>
    </TraySurface>
  );
}
