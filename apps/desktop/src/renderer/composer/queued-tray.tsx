import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat, IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import { wholeQueued } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { TrayStatus, TraySurface } from "../shared/tray-surface.tsx";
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
    color: role.contentSecondary,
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

type RowAction =
  | { readonly kind: "cancelling" }
  | { readonly kind: "sending" }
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

/**
 * Adapted from the old `composer-queue.tsx` `usePendingRows`: the tray's in-flight row actions.
 * `steerNext` steers the first queued message not already busy. A held inbox has nothing to steer
 * into, so there Steer delivers what waits instead.
 */
export function useQueuedRows(
  connection: Connection,
  chat: IdChat,
  items: readonly StoreItem[],
  held: boolean,
) {
  const [rows, setRows] = useState<ReadonlyMap<IdEntry, RowAction>>(new Map());

  const setRow = (id: IdEntry, action: RowAction | null): void =>
    setRows((current) => {
      const next = new Map(
        [...current].filter(([shown]) => shown !== id && items.some((item) => item.id === shown)),
      );

      if (action !== null) next.set(id, action);

      return next;
    });

  const act = (
    item: StoreItem,
    action: RowAction,
    verb: string,
    done: () => Promise<boolean>,
  ): void => {
    setRow(item.id, action);
    done().then(
      (cleared) => {
        if (cleared) setRow(item.id, null);
      },
      (cause: unknown) =>
        setRow(item.id, { kind: "failed", message: `Couldn't ${verb}: ${errorText(cause)}` }),
    );
  };

  const steer = (item: StoreItem): void =>
    act(item, { kind: "sending" }, held ? "send" : "steer", async () => {
      if (held) {
        await connection.call("inbox.deliver", { chat });

        return true;
      }
      const whole = await wholeQueued(connection, chat, item);

      if (whole === undefined) return true;
      await connection.call("inbox.edit", {
        chat,
        item: item.id,
        text: whole.text,
        files: (whole.files ?? []).map((file) => ({ path: file.path })),
        delivery: "steer",
      });

      return false;
    });

  const next = held ? undefined : items.find((item) => item.delivery === "queue");
  const nextAction = next === undefined ? undefined : rows.get(next.id);

  return {
    rows,
    steer,
    steerNext:
      next !== undefined && (nextAction === undefined || nextAction.kind === "failed")
        ? () => steer(next)
        : undefined,
    cancel: (item: StoreItem): void =>
      act(item, { kind: "cancelling" }, "cancel", async () => {
        await connection.call("inbox.remove", { chat, item: item.id });

        return false;
      }),
    move: (item: StoreItem, before: IdEntry | undefined): void =>
      act(item, { kind: "moving" }, "move the message", async () => {
        await connection.call("inbox.move", {
          chat,
          item: item.id,
          ...(before === undefined ? {} : { before }),
        });

        return true;
      }),
  };
}

export interface QueuedTrayProps {
  /** The rows: after Stop the steers that never landed, then the queued messages. */
  readonly items: readonly StoreItem[];
  /** Every waiting message's ID in delivery order; the items' own order without it. */
  readonly order?: readonly IdEntry[];
  readonly queue: ReturnType<typeof useQueuedRows>;
  /** Stop held the inbox: nothing lands until the next message, or Send Now. */
  readonly held?: boolean;
  readonly editingId?: IdEntry;
  readonly editBlock?: "asking" | "editing" | null;
  readonly onEdit?: (item: StoreItem) => void;
  readonly enterSteers: boolean;
}

export function QueuedTray({
  items,
  order,
  queue: { rows: rowActions, steer: onSteer, move: onMove, cancel: onCancel },
  held = false,
  editingId,
  editBlock = null,
  onEdit,
  enterSteers,
}: QueuedTrayProps): ReactElement | null {
  if (items.length === 0) return null;
  const queued = items.filter((item) => item.delivery === "queue");
  const delivery = order ?? queued.map((item) => item.id);
  const count = items.length;
  const editBlocked =
    editBlock === "editing" ? "Finish editing the queued message first." : undefined;

  return (
    <TraySurface label="Queued messages">
      <div {...props(styles.header)}>
        <span {...props(truncate, styles.title)}>
          {String(count)} queued {count === 1 ? "message" : "messages"}
        </span>
        {held ? (
          <span {...props(text.sm, intent.warning, styles.hint)}>
            {" · Held until your next message"}
          </span>
        ) : (
          enterSteers && <span {...props(text.sm, styles.hint)}> · Enter to steer</span>
        )}
      </div>
      <div data-nyte-scrollport {...props(styles.scroll)}>
        <div role="list" aria-label="Queued messages" {...props(styles.list)}>
          {items.map((item) => {
            const preview = queuedItemPreview(item);
            const action = rowActions.get(item.id);
            const above = placement(queued, delivery, item, -1);
            const below = placement(queued, delivery, item, 1);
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
                    {action?.kind === "cancelling" && (
                      <TrayStatus role="status">Cancelling…</TrayStatus>
                    )}
                    {action?.kind === "sending" && <TrayStatus role="status">Sending…</TrayStatus>}
                    {action?.kind === "failed" && (
                      <TrayStatus role="alert">{action.message}</TrayStatus>
                    )}
                  </Row.Body>
                </Row.Primary>
                {editingId !== item.id && (action === undefined || action.kind === "failed") && (
                  <Row.Actions xstyle={styles.rowActions}>
                    {onEdit !== undefined && (
                      <Button
                        iconOnly
                        icon="pencil"
                        aria-label="Edit Queued Message"
                        disabled={editBlock !== null}
                        disabledReason={editBlocked}
                        onClick={() => onEdit(item)}
                      />
                    )}
                    {held ? (
                      <Button
                        iconOnly
                        icon="arrow-up"
                        aria-label="Send Now"
                        title="Starts the next turn with what's waiting"
                        onClick={() => onSteer(item)}
                      />
                    ) : (
                      <Button
                        iconOnly
                        icon="return"
                        aria-label="Steer"
                        title="Sends without stopping the agent"
                        onClick={() => onSteer(item)}
                      />
                    )}
                    {above !== undefined && (
                      <Button
                        iconOnly
                        icon="arrow-up"
                        aria-label="Move Up"
                        onClick={() => onMove(item, above.before)}
                      />
                    )}
                    {below !== undefined && (
                      <Button
                        iconOnly
                        icon="arrow-down"
                        aria-label="Move Down"
                        onClick={() => onMove(item, below.before)}
                      />
                    )}
                    <Button
                      iconOnly
                      icon="trash"
                      aria-label="Remove Queued Message"
                      onClick={() => onCancel(item)}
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
