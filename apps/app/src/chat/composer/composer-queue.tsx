import { props } from "@stylexjs/stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode } from "react";
import type { MessageId, SessionId } from "@nyte-ai/sdk";
import { asId } from "@nyte-ai/schema";
import { Button } from "@nyte-ai/ui/button";
import type { IconName } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import type { UserMessage } from "@nyte-ai/plugin/client/presentation";
import { errorMessage } from "../../contract/errors.ts";
import { nyte } from "../../contract/nyte.ts";
import { connection } from "../../data/connection.ts";
import { UserMessageText, messageImages } from "../transcript/message-content.tsx";
import { contentDraftText } from "../../references/message-references.ts";
import { Tray } from "../trays/tray.tsx";
import { composerStyles } from "./composer.stylex.ts";

const PRIMARY = '[data-slot="row-primary"]';

type PendingRowAction =
  | { readonly kind: "cancelling" }
  | { readonly kind: "sending" }
  | { readonly kind: "failed"; readonly message: string };

export function stopReceipt(sessionId: SessionId, message: UserMessage): Promise<unknown> {
  return connection().session(sessionId).receipt(asId<"receipt">(message.id)).stop();
}

/** The queue's in-flight row actions; `steerNext` steers the first queued message not already busy. */
export function usePendingRows(sessionId: SessionId, pending: readonly UserMessage[]) {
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
    item: UserMessage,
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
        setRow(item.id, { kind: "failed", message: `Couldn't ${verb}: ${errorMessage(cause)}` }),
    );
  };

  const session = () => connection().session(sessionId);

  const steer = (item: UserMessage): void =>
    act(item, { kind: "sending" }, "steer", async () => {
      const outcome = await session().revise(item.id, item.content, { delivery: "steer" });

      return outcome.kind === "revised";
    });

  const next = pending.find((item) => item.delivery !== "steer");
  const nextAction = next === undefined ? undefined : rows.get(next.id);

  return {
    rows,
    steer,
    steerNext:
      next !== undefined && (nextAction === undefined || nextAction.kind === "failed")
        ? () => steer(next)
        : undefined,
    cancel: (item: UserMessage): void =>
      act(item, { kind: "cancelling" }, "cancel", async () => {
        await stopReceipt(sessionId, item);

        return false;
      }),
    move: (item: UserMessage, after: MessageId | null): void =>
      act(item, { kind: "sending" }, "move the message", async () => {
        const outcome = await session().reorder(item.id, { after });

        if (outcome.kind === "stale") throw new Error("the queue changed.");

        return outcome.kind === "moved";
      }),
  };
}

interface ComposerQueueProps {
  readonly pending: readonly UserMessage[];
  readonly unsent: readonly UserMessage[];
  readonly expired: readonly MessageId[];
  readonly queue: ReturnType<typeof usePendingRows>;
  readonly editingId: string | undefined;
  readonly editBlock: "asking" | "editing" | null;
  readonly enterSteers: boolean;
  readonly onEdit: (message: UserMessage) => void;
  readonly onRemoveUnsent: (message: UserMessage) => void;
  readonly onResend: (message: UserMessage) => void;
  readonly onEditBlocked: (reason: string) => void;
  readonly onReturn: () => void;
}

function QueuedMessageContent({ message }: { readonly message: UserMessage }): ReactElement {
  const content = message.source.kind === "action" ? message.source.label : message.content;
  const words = contentDraftText(content);
  const imageCount = messageImages(content).length;
  const summary = imageCount === 1 ? "1 image" : `${String(imageCount)} images`;

  return (
    <span title={words === "" ? summary : words} {...props(composerStyles.queuePreview)}>
      {words === "" ? summary : <UserMessageText text={words} />}
    </span>
  );
}

export function ComposerQueue({
  pending,
  unsent,
  expired,
  queue: { rows: rowActions, steer: onSteer, move: onMove, cancel: onCancel },
  editingId,
  editBlock,
  enterSteers,
  onEdit,
  onRemoveUnsent,
  onResend,
  onEditBlocked,
  onReturn,
}: ComposerQueueProps): ReactElement {
  const listRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<UserMessage["id"]>();
  const moving = useRef<UserMessage["id"]>(undefined);
  const count = pending.length + unsent.length;
  const order = pending.map((item) => item.id).join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps DOM focus on a row moved by keyboard: reordering reinserts rows, which drops focus.
  useLayoutEffect(() => {
    const id = moving.current;

    if (id === undefined || document.activeElement !== document.body) return;
    moving.current = undefined;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-queue-row="${CSS.escape(id)}"] ${PRIMARY}`)
      ?.focus({ preventScroll: true });
  }, [order]);

  const mac = nyte.platform === "darwin";
  const editBlocked =
    editBlock === "editing" ? "Finish editing the queued message first." : undefined;
  const keys = [...pending, ...unsent].map((item) => item.id);
  const focusKey = active !== undefined && keys.includes(active) ? active : keys[0];
  const deleteKey = mac ? "Meta+Backspace" : "Control+Delete";

  const unsentDescription = `${mac ? "Command+Backspace" : "Ctrl+Delete"} removes. Escape returns to the composer.`;
  const moveKey = mac ? "Option" : "Alt";
  const description = `Enter steers. Space or Right Arrow edits. ${moveKey}+Up Arrow or ${moveKey}+Down Arrow moves. ${unsentDescription}`;

  const placeAfter = (item: UserMessage, step: -1 | 1): MessageId | null | undefined => {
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
        if (event.currentTarget === document.activeElement) onReturn();
        run();
      }}
    />
  );

  const keyDown = (
    event: KeyboardEvent<HTMLElement>,
    item: UserMessage,
    unsentRow: boolean,
  ): void => {
    if (event.defaultPrevented || event.target !== event.currentTarget) return;
    const action = rowActions.get(item.id);

    const locked =
      event.repeat ||
      editingId === item.id ||
      action?.kind === "sending" ||
      action?.kind === "cancelling";

    if (!unsentRow && event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const after = placeAfter(item, event.key === "ArrowUp" ? -1 : 1);

      if (locked || after === undefined) return;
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
      onReturn();

      if (unsentRow) onRemoveUnsent(item);
      else onCancel(item);

      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;

    if (unsentRow) {
      if (event.key !== "Enter" || !expired.includes(item.id)) return;
      event.preventDefault();
      onReturn();
      onResend(item);

      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      onReturn();

      if (item.delivery !== "steer") onSteer(item);

      return;
    }

    if (event.key !== " " && event.key !== "ArrowRight") return;
    event.preventDefault();

    if (editBlocked === undefined) onEdit(item);
    else onEditBlocked(editBlocked);
  };

  const row = ({
    item,
    unsentRow,
    shortcuts,
    rowDescription,
    failed,
    status,
    actions,
  }: {
    readonly item: UserMessage;
    readonly unsentRow: boolean;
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
        onKeyDown={(event) => keyDown(event, item, unsentRow)}
        xstyle={composerStyles.queuePrimary}
      >
        <Row.Body xstyle={composerStyles.queueBody}>
          <QueuedMessageContent message={item} />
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
            unsentRow: false,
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
                  {item.source.kind !== "action" && (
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
                    rowButton(
                      "arrow-up",
                      "Steer",
                      () => onSteer(item),
                      "Sends without stopping the agent",
                    )}
                  {above !== undefined &&
                    rowButton("arrow-up", "Move Up", () => onMove(item, above))}
                  {below !== undefined &&
                    rowButton("arrow-down", "Move Down", () => onMove(item, below))}
                  {rowButton("trash", "Remove queued message", () => onCancel(item))}
                </>
              ),
          });
        })}
        {unsent.map((item) => {
          const retrying = item.status.kind === "unsent" ? item.status.retrying : null;
          const stopped = expired.includes(item.id);

          const reason =
            retrying === null || /[.!?]$/u.test(retrying.reason)
              ? (retrying?.reason ?? "")
              : `${retrying.reason}.`;

          return row({
            item,
            unsentRow: true,
            shortcuts: `ArrowUp ArrowDown${stopped ? " Enter" : ""}`,
            rowDescription: stopped ? `Enter sends. ${unsentDescription}` : unsentDescription,
            failed: retrying !== null,
            status: retrying !== null && (
              <Tray.Status role="alert">
                {`Couldn't send: ${reason}${stopped ? "" : " Retrying…"}`}
              </Tray.Status>
            ),
            actions: (
              <>
                {stopped && rowButton("arrow-up", "Send queued message", () => onResend(item))}
                {rowButton("trash", "Remove queued message", () => onRemoveUnsent(item))}
              </>
            ),
          });
        })}
      </Tray.List>
    </Tray>
  );
}
