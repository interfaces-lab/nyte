import type { IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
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
  status: {
    display: "block",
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

type RowAction =
  | { readonly kind: "moving" }
  | { readonly kind: "failed"; readonly message: string };

/** Where a move puts the message: just before `before` in the inbox, or last without one. */
interface Placement {
  readonly before: IdEntry | undefined;
}

/**
 * Adapted from the old `composer-queue.tsx` `placeAfter`: up goes before the queued message above,
 * down before whatever is delivered after the queued message below. `order` is the whole inbox in
 * delivery order, steers included, since `inbox.move` places among all of it.
 */
export function placement(
  items: readonly StoreItem[],
  order: readonly IdEntry[],
  item: StoreItem,
  step: -1 | 1,
): Placement | undefined {
  const index = items.findIndex((queued) => queued.id === item.id);

  if (index < 0) return undefined;

  if (step === -1) {
    const above = items[index - 1];

    return above === undefined ? undefined : { before: above.id };
  }
  const below = items[index + 1];

  if (below === undefined) return undefined;
  const at = order.indexOf(below.id);

  return { before: at < 0 ? undefined : order[at + 1] };
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export interface QueuedTrayProps {
  readonly items: readonly StoreItem[];
  /** Every waiting message's ID in delivery order; the items' own order without it. */
  readonly order?: readonly IdEntry[];
  readonly editingId?: IdEntry;
  readonly editBlock?: "asking" | "editing" | null;
  readonly onEdit?: (item: StoreItem) => void;
  readonly enterSteers: boolean;
  readonly onSteer: (item: StoreItem) => void;
  readonly onRemove: (id: IdEntry) => void;
  readonly onMove?: (item: StoreItem, before: IdEntry | undefined) => Promise<unknown>;
}

export function QueuedTray({
  items,
  order,
  editingId,
  editBlock = null,
  onEdit,
  enterSteers,
  onSteer,
  onRemove,
  onMove,
}: QueuedTrayProps): ReactElement | null {
  const [rowActions, setRowActions] = useState<ReadonlyMap<IdEntry, RowAction>>(new Map());

  if (items.length === 0) return null;
  const delivery = order ?? items.map((item) => item.id);

  const setRow = (id: IdEntry, action: RowAction | undefined): void =>
    setRowActions((current) => {
      const next = new Map(current);

      if (action === undefined) next.delete(id);
      else next.set(id, action);

      return next;
    });

  const move = (item: StoreItem, to: Placement): void => {
    if (onMove === undefined) return;
    setRow(item.id, { kind: "moving" });
    onMove(item, to.before).then(
      () => setRow(item.id, undefined),
      (cause: unknown) =>
        setRow(item.id, {
          kind: "failed",
          message: `Couldn't move the message: ${errorText(cause)}`,
        }),
    );
  };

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
            const action = rowActions.get(item.id);
            const above = onMove === undefined ? undefined : placement(items, delivery, item, -1);
            const below = onMove === undefined ? undefined : placement(items, delivery, item, 1);
            return (
              <Row
                key={item.id}
                role="listitem"
                data-queue-row={item.id}
                revealActions={action?.kind !== "failed"}
                interactive
                selected={editingId === item.id}
                xstyle={styles.row}
              >
                <Row.Primary render={<div />} xstyle={styles.primary}>
                  <Row.Body xstyle={styles.body}>
                    <span title={preview} {...props(styles.preview)}>
                      {preview}
                    </span>
                    {action?.kind === "failed" && (
                      <span role="alert" {...props(text.sm, intent.danger, styles.status)}>
                        {action.message}
                      </span>
                    )}
                  </Row.Body>
                </Row.Primary>
                {editingId !== item.id && action?.kind !== "moving" && (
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
                    {above !== undefined && (
                      <Button
                        iconOnly
                        icon="arrow-up"
                        aria-label="Move Up"
                        onClick={() => move(item, above)}
                      />
                    )}
                    {below !== undefined && (
                      <Button
                        iconOnly
                        icon="arrow-down"
                        aria-label="Move Down"
                        onClick={() => move(item, below)}
                      />
                    )}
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
