import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat, IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import { wholeQueued } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import type { IconName } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { Tray } from "../chat/trays/tray.tsx";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { tray } from "../theme/schema.stylex.ts";

const PRIMARY = '[data-slot="row-primary"]';

const styles = create({
  surface: { order: 0 },
  held: { color: role.contentSecondary },
  primary: { color: role.contentSecondary, cursor: "default" },
  body: { marginBlock: space.s1 },
  preview: {
    display: "-webkit-box",
    overflow: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
  },
  more: {
    paddingBlock: space.s1,
    paddingInline: `calc(${tray.paddingInline} - ${tray.rowInset})`,
    color: role.contentTertiary,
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
  /** How many more wait behind the ones the watch sent. */
  readonly more?: number;
  /** Every waiting message's ID in delivery order; the items' own order without it. */
  readonly order?: readonly IdEntry[];
  readonly queue: ReturnType<typeof useQueuedRows>;
  /** Stop held the inbox: nothing lands until the next message, or Send Now. */
  readonly held?: boolean;
  readonly editingId?: IdEntry;
  readonly editBlock?: "asking" | "editing" | null;
  readonly enterSteers: boolean;
  readonly onEdit: (item: StoreItem) => void;
  readonly onEditBlocked: (reason: string) => void;
  /** Gives focus back to the composer. */
  readonly onReturn: () => void;
}

/**
 * Adapted from the old `composer-queue.tsx` `ComposerQueue`: the rows take focus one at a time,
 * and each answers the keys its `aria-description` names.
 */
export function QueuedTray({
  items,
  more = 0,
  order,
  queue: { rows: rowActions, steer: onSteer, move: onMove, cancel: onCancel },
  held = false,
  editingId,
  editBlock = null,
  enterSteers,
  onEdit,
  onEditBlocked,
  onReturn,
}: QueuedTrayProps): ReactElement {
  const listRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<IdEntry>();
  const moving = useRef<IdEntry>(undefined);
  const queued = items.filter((item) => item.delivery === "queue");
  const delivery = order ?? queued.map((item) => item.id);
  const count = items.length + more;
  const shown = items.map((item) => item.id).join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps DOM focus on a row moved by keyboard: reordering reinserts rows, which drops focus.
  useLayoutEffect(() => {
    const id = moving.current;

    if (id === undefined || document.activeElement !== document.body) return;
    moving.current = undefined;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-queue-row="${CSS.escape(id)}"] ${PRIMARY}`)
      ?.focus({ preventScroll: true });
  }, [shown]);

  const mac = getShellBridge().platform === "darwin";
  const editBlocked =
    editBlock === "editing" ? "Finish editing the queued message first." : undefined;
  const focusKey = items.some((item) => item.id === active) ? active : items[0]?.id;
  const deleteKey = mac ? "Meta+Backspace" : "Control+Delete";
  const moveKey = mac ? "Option" : "Alt";
  const description = `Enter ${held ? "sends now" : "steers"}. Space or Right Arrow edits. ${moveKey}+Up Arrow or ${moveKey}+Down Arrow moves. ${mac ? "Command+Backspace" : "Ctrl+Delete"} removes. Escape returns to the composer.`;

  const rowButton = (icon: IconName, label: string, run: () => void, title?: string) => (
    <Button
      iconOnly
      icon={icon}
      aria-label={label}
      title={title}
      onClick={(event) => {
        if (event.currentTarget === document.activeElement) onReturn();
        run();
      }}
    />
  );

  const keyDown = (event: KeyboardEvent<HTMLElement>, item: StoreItem): void => {
    if (event.defaultPrevented || event.target !== event.currentTarget) return;
    const action = rowActions.get(item.id);
    const locked =
      event.repeat || editingId === item.id || (action !== undefined && action.kind !== "failed");

    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const to = placement(queued, delivery, item, event.key === "ArrowUp" ? -1 : 1);

      if (locked || to === undefined) return;
      moving.current = item.id;
      onMove(item, to.before);

      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const rows = [...(listRef.current?.querySelectorAll(`[data-queue-row] ${PRIMARY}`) ?? [])];
      const index = rows.indexOf(event.currentTarget);
      const step = event.key === "ArrowUp" ? -1 : 1;
      const next = rows[Math.max(0, Math.min(rows.length - 1, index + step))];

      if (next instanceof HTMLElement) next.focus({ preventScroll: true });

      return;
    }

    if (locked) return;

    const remove = mac
      ? event.metaKey && event.key === "Backspace"
      : event.ctrlKey && event.key === "Delete";

    if (remove) {
      event.preventDefault();
      onReturn();
      onCancel(item);

      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;

    if (event.key === "Enter") {
      event.preventDefault();
      onReturn();
      onSteer(item);

      return;
    }

    if (event.key !== " " && event.key !== "ArrowRight") return;
    event.preventDefault();

    if (editBlock === null) onEdit(item);
    else if (editBlocked !== undefined) onEditBlocked(editBlocked);
  };

  return (
    <Tray open={count > 0} label="Queued messages" onClose={onReturn} xstyle={styles.surface}>
      <Tray.Header>
        <Tray.Title>
          {String(count)} queued {count === 1 ? "message" : "messages"}
          {held ? (
            <span {...props(text.sm, intent.warning, styles.held)}>
              {" · Held until your next message"}
            </span>
          ) : (
            enterSteers && <span {...props(text.sm)}> · Enter to steer</span>
          )}
        </Tray.Title>
      </Tray.Header>
      <Tray.List ref={listRef} role="list" aria-label="Queued messages">
        {items.map((item) => {
          const preview = queuedItemPreview(item);
          const action = rowActions.get(item.id);
          const above = placement(queued, delivery, item, -1);
          const below = placement(queued, delivery, item, 1);

          return (
            <Tray.Row
              key={item.id}
              role="listitem"
              data-queue-row={item.id}
              selected={editingId === item.id}
              revealActions={action?.kind !== "failed"}
            >
              <Row.Primary
                render={<div />}
                tabIndex={focusKey === item.id ? 0 : -1}
                aria-keyshortcuts={`ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown Enter Space ArrowRight Escape ${deleteKey}`}
                aria-description={description}
                onFocus={() => setActive(item.id)}
                onKeyDown={(event) => keyDown(event, item)}
                xstyle={styles.primary}
              >
                <Row.Body xstyle={styles.body}>
                  <span title={preview} {...props(styles.preview)}>
                    {preview}
                  </span>
                  {action?.kind === "cancelling" && (
                    <Tray.Status role="status">Cancelling…</Tray.Status>
                  )}
                  {action?.kind === "sending" && <Tray.Status role="status">Sending…</Tray.Status>}
                  {action?.kind === "failed" && (
                    <Tray.Status role="alert">{action.message}</Tray.Status>
                  )}
                </Row.Body>
              </Row.Primary>
              {editingId !== item.id && (action === undefined || action.kind === "failed") && (
                <Tray.RowActions>
                  <Button
                    iconOnly
                    icon="pencil"
                    aria-label="Edit Queued Message"
                    disabled={editBlock !== null}
                    disabledReason={editBlocked}
                    onClick={() => onEdit(item)}
                  />
                  {rowButton(
                    "arrow-up",
                    held ? "Send Now" : "Steer",
                    () => onSteer(item),
                    held
                      ? "Starts the next turn with what's waiting"
                      : "Sends without stopping the agent",
                  )}
                  {above !== undefined &&
                    rowButton("arrow-up", "Move Up", () => onMove(item, above.before))}
                  {below !== undefined &&
                    rowButton("arrow-down", "Move Down", () => onMove(item, below.before))}
                  {rowButton("trash", "Remove Queued Message", () => onCancel(item))}
                </Tray.RowActions>
              )}
            </Tray.Row>
          );
        })}
        {more > 0 && (
          <div role="listitem" {...props(text.sm, styles.more)}>
            +{String(more)} more
          </div>
        )}
      </Tray.List>
    </Tray>
  );
}
