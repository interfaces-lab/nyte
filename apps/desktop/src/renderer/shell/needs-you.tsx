import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Popover } from "@nyte-ai/ui/popover";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { ToastStack, toast, toastHolds, useHeldToasts, useToasts } from "@nyte-ai/ui/toast";
import type { HeldToast } from "@nyte-ai/ui/toast";
import { NeedsYouList } from "./needs-you-list.tsx";
import type { Visits } from "./needs-you-list.tsx";
import { NEEDS_YOU_ANCHOR, needsYouStyles as styles } from "./needs-you.stylex.ts";

const BADGE_CAP = 9;

/**
 * Base UI traps focus in a popover only when it holds a close part, so the list renders a hidden one.
 *
 * The title bar clips the bell when the workbench leaves the chat side no room, and Chromium hides a box
 * anchored to a clipped anchor, so the stack lets go of the bell until it shows again. A bell
 * clipped flush to the edge still counts as intersecting, so only a visible area counts as shown.
 *
 * `waiting` are the chats that wait on the person now, listed with the held toasts until they are
 * answered or dismissed; `urgent` marks the count when one of them asks a question, for a secret or
 * for permission.
 */
export function NeedsYou({
  waiting,
  urgent: asking,
  onDismissWaiting,
}: {
  readonly waiting: readonly HeldToast[];
  readonly urgent: boolean;
  readonly onDismissWaiting: (id: string) => void;
}): ReactElement {
  const toasts = useToasts();
  const heldToasts = useHeldToasts();
  const held = [...waiting, ...heldToasts];
  const [open, setOpen] = useState(false);
  const [bellShown, setBellShown] = useState(true);
  const [visits, setVisits] = useState<Visits>({ opened: 0, closed: 0 });
  const bell = useRef<HTMLButtonElement>(null);
  const live = toasts.filter((item) => item.transitionStatus !== "ending");
  const holding = [...live.filter(toastHolds), ...held];
  const urgent = asking || holding.some((item) => item.type === "error");

  const dismiss = (id: string): void => {
    if (waiting.some((item) => item.id === id)) onDismissWaiting(id);
    else toast.close(id);
  };

  const close = (event: Event): void => {
    setOpen(false);
    setVisits({ ...visits, closed: eventTime(event) });

    for (const item of live) {
      if (item.type === "loading" || item.timeout === 0) continue;

      if (toastHolds(item)) toast.hold(item.id);
      else toast.close(item.id);
    }
  };

  return (
    <Popover.Root
      open={open}
      modal="trap-focus"
      onOpenChange={(next, details) => {
        if (!next) {
          close(details.event);

          return;
        }

        setOpen(true);
        setVisits({ ...visits, opened: eventTime(details.event) });
      }}
    >
      <span ref={observeBell(setBellShown)} {...props(styles.anchor)}>
        <Popover.Trigger
          ref={bell}
          render={<Button iconOnly icon="bell" aria-label={label(holding.length)} />}
        />
        {holding.length > 0 && (
          <span
            aria-hidden
            {...props(urgent && intent.danger, text.xs, styles.badge, urgent && styles.urgent)}
          >
            {holding.length > BADGE_CAP ? `${String(BADGE_CAP)}+` : String(holding.length)}
          </span>
        )}
      </span>
      <ToastStack anchor={bellShown ? NEEDS_YOU_ANCHOR : undefined} hidden={open} />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={4}>
          <NeedsYouList
            live={live}
            held={held}
            visits={visits}
            onAct={(item, event) => {
              close(event.nativeEvent);
              bell.current?.focus();
              if (!waiting.some((row) => row.id === item.id)) toast.close(item.id);
              item.actionProps?.onClick?.(event);
            }}
            onDismiss={dismiss}
          />
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function observeBell(
  onChange: (shown: boolean) => void,
): (bell: HTMLElement | null) => (() => void) | undefined {
  return (bell) => {
    if (bell === null) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);

        if (entry !== undefined) onChange(entry.intersectionRatio > 0);
      },
      { threshold: 0.01 },
    );

    observer.observe(bell);

    return () => observer.disconnect();
  };
}

function eventTime(event: Event): number {
  return performance.timeOrigin + event.timeStamp;
}

function label(count: number): string {
  if (count === 0) return "Needs You";

  return `Needs You, ${count} item${count === 1 ? "" : "s"}`;
}
