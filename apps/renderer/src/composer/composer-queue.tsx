import type { IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import type { IconName } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { errorText } from "./composer-draft.ts";
import { ComposerReadOnly } from "./composer-surface.tsx";
import { Tray } from "./composer-tray.tsx";
import { composerStyles } from "./composer.stylex.ts";

const PRIMARY = '[data-slot="row-primary"]';

export type PendingRowAction =
  | { readonly kind: "cancelling" }
  | { readonly kind: "sending" }
  | { readonly kind: "failed"; readonly message: string };

export interface UnsentQueueItem {
  readonly item: StoreItem;
  readonly reason?: string;
  readonly stopped?: boolean;
}

export interface PendingQueueActions {
  readonly rows: ReadonlyMap<string, PendingRowAction>;
  readonly steer: (item: StoreItem) => void;
  readonly steerNext: (() => void) | undefined;
  readonly cancel: (item: StoreItem) => void;
  readonly move: (item: StoreItem, after: IdEntry | null) => void;
}

export interface UsePendingRowsOptions {
  readonly pending: readonly StoreItem[];
  readonly onSteerItem?: (item: StoreItem) => void | Promise<unknown>;
  readonly onDeliverInbox?: () => void | Promise<unknown>;
  readonly onRemoveInboxItem?: (id: IdEntry) => void | Promise<unknown>;
  readonly onMoveInboxItem?: (id: IdEntry, after: IdEntry | null) => void | Promise<unknown>;
}

/** The queue's in-flight row actions; `steerNext` steers the first queued message not already busy. */
export function usePendingRows({
  pending,
  onSteerItem,
  onDeliverInbox,
  onRemoveInboxItem,
  onMoveInboxItem,
}: UsePendingRowsOptions): PendingQueueActions {
  const [rows, setRows] = useState<ReadonlyMap<string, PendingRowAction>>(new Map());

  const setRow = (id: string, action: PendingRowAction | null): void =>
    setRows((current) => {
      const next = new Map(
        [...current].filter(([shown]) => shown !== id && pending.some((item) => item.id === shown)),
      );

      if (action !== null) next.set(id, action);

      return next;
    });

  const act = (
    item: StoreItem,
    action: PendingRowAction,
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

  const steer = (item: StoreItem): void => {
    const runner = onSteerItem ?? (onDeliverInbox === undefined ? undefined : () => onDeliverInbox());

    if (runner === undefined) return;

    act(item, { kind: "sending" }, "steer", async () => {
      await runner(item);

      return true;
    });
  };

  const next = pending.find((item) => item.delivery !== "steer");
  const nextAction = next === undefined ? undefined : rows.get(next.id);
  const canSteer = onSteerItem !== undefined || onDeliverInbox !== undefined;

  return {
    rows,
    steer,
    steerNext:
      canSteer && next !== undefined && (nextAction === undefined || nextAction.kind === "failed")
        ? () => steer(next)
        : undefined,
    cancel: (item: StoreItem): void => {
      if (onRemoveInboxItem === undefined) return;
      act(item, { kind: "cancelling" }, "cancel", async () => {
        await onRemoveInboxItem(item.id);

        return false;
      });
    },
    move: (item: StoreItem, after: IdEntry | null): void => {
      if (onMoveInboxItem === undefined) return;
      act(item, { kind: "sending" }, "move the message", async () => {
        await onMoveInboxItem(item.id, after);

        return true;
      });
    },
  };
}

export interface ComposerQueueProps {
  readonly pending: readonly StoreItem[];
  readonly unsent?: readonly UnsentQueueItem[];
  readonly queue?: PendingQueueActions;
  readonly editingId?: string;
  readonly editBlock?: "asking" | "editing" | null;
  readonly enterSteers?: boolean;
  readonly onEdit?: (item: StoreItem) => void;
  readonly onSteer?: (item: StoreItem) => void;
  readonly onMove?: (item: StoreItem, after: IdEntry | null) => void;
  readonly onCancel?: (item: StoreItem) => void;
  readonly onRemoveUnsent?: (item: StoreItem) => void;
  readonly onResend?: (item: StoreItem) => void;
  readonly onEditBlocked?: (reason: string) => void;
  readonly onReturn?: () => void;
}

function QueuedMessageContent({ item }: { readonly item: StoreItem }): ReactElement {
  const words = item.text.trim();
  const imageCount = (item.files ?? []).filter((file) => file.mime.startsWith("image/")).length;
  const fileCount = item.files?.length ?? 0;

  const summary =
    imageCount > 0
      ? imageCount === 1
        ? "1 image"
        : `${String(imageCount)} images`
      : fileCount === 1
        ? "1 file"
        : `${String(fileCount)} files`;

  return (
    <span title={words === "" ? summary : words} {...props(composerStyles.queuePreview)}>
      {words === "" ? summary : <ComposerReadOnly text={words} />}
    </span>
  );
}

const EMPTY_ACTIONS: ReadonlyMap<string, PendingRowAction> = new Map();

export function ComposerQueue({
  pending,
  unsent = [],
  queue,
  editingId,
  editBlock = null,
  enterSteers = false,
  onEdit,
  onSteer: onSteerProp,
  onMove: onMoveProp,
  onCancel: onCancelProp,
  onRemoveUnsent,
  onResend,
  onEditBlocked,
  onReturn,
}: ComposerQueueProps): ReactElement {
  const listRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<IdEntry>();
  const moving = useRef<IdEntry>(undefined);
  const count = pending.length + unsent.length;
  const order = pending.map((item) => item.id).join(" ");

  const rowActions = queue?.rows ?? EMPTY_ACTIONS;
  const onSteer = queue?.steer ?? onSteerProp;
  const onMove = queue?.move ?? onMoveProp;
  const onCancel = queue?.cancel ?? onCancelProp;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps DOM focus on a row moved by keyboard: reordering reinserts rows, which drops focus.
  useLayoutEffect(() => {
    const id = moving.current;

    if (id === undefined || document.activeElement !== document.body) return;
    moving.current = undefined;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-queue-row="${CSS.escape(id)}"] ${PRIMARY}`)
      ?.focus({ preventScroll: true });
  }, [order]);

  const mac = getShellBridge().platform === "darwin";
  const editBlocked =
    editBlock === "editing" ? "Finish editing the queued message first." : undefined;
  const keys = [...pending.map((item) => item.id), ...unsent.map((entry) => entry.item.id)];
  const focusKey = active !== undefined && keys.includes(active) ? active : keys[0];
  const deleteKey = mac ? "Meta+Backspace" : "Control+Delete";

  const unsentDescription = `${mac ? "Command+Backspace" : "Ctrl+Delete"} removes. Escape returns to the composer.`;
  const moveKey = mac ? "Option" : "Alt";
  const description = `Enter steers. Space or Right Arrow edits. ${moveKey}+Up Arrow or ${moveKey}+Down Arrow moves. ${unsentDescription}`;

  const placeAfter = (item: StoreItem, step: -1 | 1): IdEntry | null | undefined => {
    const index = pending.findIndex((queued) => queued.id === item.id);

    if (index < 0) return undefined;

    if (step === 1) return pending[index + 1]?.id;

    return index === 0 ? undefined : (pending[index - 2]?.id ?? null);
  };

  const rowButton = (icon: IconName, label: string, run: () => void, title?: string) => (
    <Button
      iconOnly
      icon={icon}
      aria-label={label}
      title={title}
      onClick={(event) => {
        if (event.currentTarget === document.activeElement) onReturn?.();
        run();
      }}
    />
  );

  const keyDown = (
    event: KeyboardEvent<HTMLElement>,
    item: StoreItem,
    unsentEntry: UnsentQueueItem | undefined,
  ): void => {
    if (event.defaultPrevented || event.target !== event.currentTarget) return;
    const action = rowActions.get(item.id);
    const unsentRow = unsentEntry !== undefined;

    const locked =
      event.repeat ||
      editingId === item.id ||
      action?.kind === "sending" ||
      action?.kind === "cancelling";

    if (!unsentRow && event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const after = placeAfter(item, event.key === "ArrowUp" ? -1 : 1);

      if (locked || after === undefined || onMove === undefined) return;
      moving.current = item.id;
      onMove(item, after);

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
      onReturn?.();

      if (unsentRow) onRemoveUnsent?.(item);
      else onCancel?.(item);

      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;

    if (unsentRow) {
      if (event.key !== "Enter" || unsentEntry.stopped !== true) return;
      event.preventDefault();
      onReturn?.();
      onResend?.(item);

      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      onReturn?.();

      if (item.delivery !== "steer") onSteer?.(item);

      return;
    }

    if (event.key !== " " && event.key !== "ArrowRight") return;
    event.preventDefault();

    if (editBlocked === undefined) onEdit?.(item);
    else onEditBlocked?.(editBlocked);
  };

  const row = ({
    item,
    unsentEntry,
    shortcuts,
    rowDescription,
    failed,
    status,
    actions,
  }: {
    readonly item: StoreItem;
    readonly unsentEntry?: UnsentQueueItem;
    readonly shortcuts: string;
    readonly rowDescription: string;
    readonly failed: boolean;
    readonly status: ReactNode;
    readonly actions: ReactNode;
  }): ReactElement => (
    <Tray.Row
      key={item.id}
      role="listitem"
      data-queue-row={item.id}
      selected={editingId === item.id}
      revealActions={!failed}
    >
      <Row.Primary
        render={<div />}
        tabIndex={focusKey === item.id ? 0 : -1}
        aria-keyshortcuts={`${shortcuts} Escape ${deleteKey}`}
        aria-description={rowDescription}
        onFocus={() => setActive(item.id)}
        onKeyDown={(event) => keyDown(event, item, unsentEntry)}
        xstyle={composerStyles.queuePrimary}
      >
        <Row.Body xstyle={composerStyles.queueBody}>
          <QueuedMessageContent item={item} />
          {status}
        </Row.Body>
      </Row.Primary>
      {actions !== false && <Tray.RowActions>{actions}</Tray.RowActions>}
    </Tray.Row>
  );

  return (
    <Tray open={count > 0} label="Queued messages" onClose={onReturn}>
      <Tray.Header>
        <Tray.Title>
          {String(count)} queued {count === 1 ? "message" : "messages"}
          {enterSteers && <span {...props(text.sm)}> · Enter to steer</span>}
        </Tray.Title>
      </Tray.Header>
      <Tray.List ref={listRef} role="list" aria-label="Queued messages">
        {pending.map((item) => {
          const action = rowActions.get(item.id);
          const above = placeAfter(item, -1);
          const below = placeAfter(item, 1);

          return row({
            item,
            shortcuts: "ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown Enter Space ArrowRight",
            rowDescription: description,
            failed: action?.kind === "failed",
            status:
              action?.kind === "cancelling" ? (
                <Tray.Status role="status">Cancelling…</Tray.Status>
              ) : (
                action?.kind === "failed" && (
                  <Tray.Status role="alert">{action.message}</Tray.Status>
                )
              ),
            actions: action?.kind !== "cancelling" &&
              action?.kind !== "sending" &&
              editingId !== item.id && (
                <>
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
                  {item.delivery !== "steer" &&
                    onSteer !== undefined &&
                    rowButton(
                      "arrow-up",
                      "Steer",
                      () => onSteer(item),
                      "Sends without stopping the agent",
                    )}
                  {above !== undefined &&
                    onMove !== undefined &&
                    rowButton("arrow-up", "Move Up", () => onMove(item, above))}
                  {below !== undefined &&
                    onMove !== undefined &&
                    rowButton("arrow-down", "Move Down", () => onMove(item, below))}
                  {onCancel !== undefined &&
                    rowButton("trash", "Remove queued message", () => onCancel(item))}
                </>
              ),
          });
        })}
        {unsent.map((entry) => {
          const { item, reason: rawReason, stopped = false } = entry;
          const hasReason = rawReason !== undefined && rawReason.length > 0;

          const reason =
            !hasReason || /[.!?]$/u.test(rawReason) ? (rawReason ?? "") : `${rawReason}.`;

          return row({
            item,
            unsentEntry: entry,
            shortcuts: `ArrowUp ArrowDown${stopped ? " Enter" : ""}`,
            rowDescription: stopped ? `Enter sends. ${unsentDescription}` : unsentDescription,
            failed: hasReason,
            status: hasReason && (
              <Tray.Status role="alert">
                {`Couldn't send: ${reason}${stopped ? "" : " Retrying…"}`}
              </Tray.Status>
            ),
            actions: (
              <>
                {stopped &&
                  onResend !== undefined &&
                  rowButton("arrow-up", "Send queued message", () => onResend(item))}
                {onRemoveUnsent !== undefined &&
                  rowButton("trash", "Remove queued message", () => onRemoveUnsent(item))}
              </>
            ),
          });
        })}
      </Tray.List>
    </Tray>
  );
}
