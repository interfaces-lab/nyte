import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { ToastGlyph, toastHolds } from "@nyte-ai/ui/toast";
import type { HeldToast, ToastItem } from "@nyte-ai/ui/toast";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { needsYouListStyles as styles } from "./needs-you-list.stylex.ts";

export interface Visits {
  readonly opened: number;
  readonly closed: number;
}

/** `held` also carries the chats that wait on the person now, which hold until they're answered. */
export function NeedsYouList({
  live,
  held,
  visits,
  onAct,
  onDismiss,
}: {
  readonly live: readonly ToastItem[];
  readonly held: readonly HeldToast[];
  readonly visits: Visits;
  readonly onAct: (item: HeldToast, event: MouseEvent<HTMLButtonElement>) => void;
  readonly onDismiss: (id: string) => void;
}): ReactElement {
  const now = useNowMinute();
  const popup = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string>();
  const rows = [...live, ...held].toSorted((a, b) => (b.data?.at ?? 0) - (a.data?.at ?? 0));
  const active = rows.find((item) => item.id === activeId) ?? rows[0];

  return (
    <Popover.Popup
      ref={popup}
      aria-label="Needs You"
      initialFocus={() =>
        popup.current?.querySelector<HTMLElement>("[data-entry-id][tabindex='0']") ?? true
      }
    >
      <div
        onKeyDown={(event) => moveInList(event, () => popup.current?.focus(), onDismiss)}
        {...props(styles.panel)}
      >
        <Popover.Close tabIndex={-1} {...props(srOnly)}>
          Close Needs You
        </Popover.Close>
        <div {...props(styles.head)}>
          <h2 {...props(text.base, styles.heading)}>Needs You</h2>
          {rows.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              tone="neutral"
              onClick={() => {
                for (const item of rows) onDismiss(item.id);
              }}
            >
              Dismiss All
            </Button>
          )}
        </div>
        {rows.length === 0 ? (
          <div {...props(styles.empty)}>
            <Icon name="inbox-checked" size="lg" />
            <p {...props(text.sm, styles.emptyText)}>Nothing needs you</p>
          </div>
        ) : (
          <div role="list" {...props(styles.list)}>
            {rows.map((item) => (
              <NeedsYouEntry
                key={item.id}
                item={item}
                active={item === active}
                fresh={(item.data?.at ?? 0) > visits.closed && toastHolds(item)}
                arriving={(item.data?.at ?? 0) > visits.opened}
                age={formatTimeAgo(item.data?.at ?? now, now)}
                onFocus={() => setActiveId(item.id)}
                onAct={(event) => onAct(item, event)}
                onDismiss={() => onDismiss(item.id)}
              />
            ))}
          </div>
        )}
        {rows.length > 0 && (
          <div {...props(text.xs, styles.foot)}>
            <span {...props(styles.hint)}>
              <Kbd keys={["↑", "↓"]} />
              Move
            </span>
            {active?.actionProps !== undefined && (
              <span {...props(styles.hint)}>
                <Kbd keys={["↵"]} />
                {active.actionProps.children}
              </span>
            )}
            <span {...props(styles.hint)}>
              <Kbd keys={["⌫"]} />
              Dismiss
            </span>
          </div>
        )}
      </div>
    </Popover.Popup>
  );
}

function NeedsYouEntry({
  item,
  active,
  fresh,
  arriving,
  age,
  onFocus,
  onAct,
  onDismiss,
}: {
  readonly item: HeldToast;
  readonly active: boolean;
  readonly fresh: boolean;
  readonly arriving: boolean;
  readonly age: string;
  readonly onFocus: () => void;
  readonly onAct: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onDismiss: () => void;
}): ReactElement {
  const action = item.actionProps;
  const titleId = useId();
  const actionId = useId();
  const describedBy = useId();
  const count = item.data?.count ?? 1;

  return (
    <Row
      variant="bare"
      role="listitem"
      onFocus={onFocus}
      xstyle={[text.sm, styles.entry, arriving && styles.arriving]}
    >
      <Row.Primary
        data-entry-id={item.id}
        tabIndex={active ? 0 : -1}
        aria-labelledby={action === undefined ? titleId : `${titleId} ${actionId}`}
        aria-describedby={item.description === undefined ? undefined : describedBy}
        render={action === undefined ? <div role="group" /> : undefined}
        onClick={action === undefined ? undefined : onAct}
        xstyle={[styles.target, action === undefined && styles.inert]}
      />
      <ToastGlyph type={item.type} />
      <span id={titleId} {...props(text.base, truncate, styles.title, fresh && styles.unreadTitle)}>
        {item.title}
      </span>
      <span aria-hidden {...props(text.xs, styles.trail)}>
        {count > 1 && <span>×{count}</span>}
        {age}
        {fresh && <span {...props(intent.primary, styles.dot)} />}
      </span>
      <span {...props(styles.dismiss)}>
        <Button
          size="sm"
          iconOnly
          icon="close"
          tabIndex={-1}
          aria-label="Dismiss"
          onClick={onDismiss}
        />
      </span>
      {item.description !== undefined && (
        <p id={describedBy} {...props(text.sm, styles.description)}>
          {item.description}
        </p>
      )}
      {action !== undefined && (
        <span id={actionId} {...props(intent.primary, text.sm, styles.action)}>
          {action.children}
        </span>
      )}
    </Row>
  );
}

function moveInList(
  event: KeyboardEvent<HTMLDivElement>,
  focusPopup: () => void,
  dismiss: (id: string) => void,
): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  const target = event.target instanceof Node ? event.target : null;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-entry-id]")];
  const at = rows.findIndex((row) => row.parentElement?.contains(target) ?? false);

  const move = (index: number): void => {
    event.preventDefault();
    rows[Math.min(Math.max(index, 0), rows.length - 1)]?.focus();
  };

  if (at === -1) {
    if (event.key === "ArrowDown") move(rows.findIndex((row) => row.tabIndex === 0));

    return;
  }

  const steps: Partial<Record<string, number>> = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: rows.length - 1,
  };
  const index = steps[event.key];
  const id = rows[at]?.dataset.entryId;

  if (index !== undefined) move(index);

  if ((event.key !== "Backspace" && event.key !== "Delete") || id === undefined) return;
  event.preventDefault();
  const neighbour = rows[at + 1] ?? rows[at - 1];

  dismiss(id);

  if (neighbour === undefined) focusPopup();
  else neighbour.focus();
}
